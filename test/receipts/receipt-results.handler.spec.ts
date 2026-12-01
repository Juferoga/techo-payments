import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EventEnvelope } from '../../src/messaging/domain-event';
import { RegisterPaymentService } from '../../src/payments/register-payment.service';
import { ReceiptResultsHandler } from '../../src/receipts/receipt-results.handler';
import { anInvoice, MutableClock } from '../support/fixtures';
import { InMemoryStore } from '../support/in-memory';

describe('resultados de recibos', () => {
  let store: InMemoryStore;
  let handler: ReceiptResultsHandler;
  let receiptId: string;
  let paymentId: string;

  const result = (eventType: string, data: Record<string, unknown> = {}): EventEnvelope => ({
    eventId: randomUUID(),
    eventType,
    version: 1,
    occurredAt: '2026-12-01T10:00:00-05:00',
    requestId: 'req-1',
    traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-00`,
    source: 'receipts',
    data: { receiptId, paymentId, ...data },
  });
  const generated = () => result('receipt.generated', { objectKey: `receipts/${paymentId}.pdf` });
  const failed = () => result('receipt.failed', { reason: 'No se pudo dibujar el PDF' });
  const receipt = () => store.receipts.get(receiptId)!;

  beforeEach(async () => {
    store = new InMemoryStore();
    const clock = new MutableClock();
    const invoice = anInvoice();
    store.invoices.set(invoice.id, invoice);
    const registration = await new RegisterPaymentService(store, clock).register({
      idempotencyKey: 'llave',
      invoiceId: invoice.id,
      amount: 900_000,
      method: 'SIMULATED_TRANSFER',
    });
    receiptId = registration.receipt.id;
    paymentId = registration.payment.id;
    handler = new ReceiptResultsHandler(store, clock);
  });

  it('deja listo el recibo, avisa una vez y descarta el duplicado', async () => {
    const event = generated();

    expect(await handler.handle(event)).toBe('ready');
    expect(await handler.handle(event)).toBe('duplicate');
    expect(await handler.handle(generated())).toBe('ignored');

    expect(receipt().status).toBe('READY');
    expect(store.events('receipt.ready')).toHaveLength(1);
    expect(store.events('receipt.ready')[0]).toMatchObject({
      data: { receiptId, paymentId, tenantUserId: 'inquilino.demo', receiptNumber: 'TECHO-2026-000001' },
    });
  });

  it('reintenta solo hasta tres intentos y luego deja el recibo fallido', async () => {
    const outcomes = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      outcomes.push(await handler.handle(failed()));
    }

    expect(outcomes).toEqual(['retry', 'retry', 'exhausted', 'ignored']);
    expect(receipt()).toMatchObject({ status: 'FAILED', attempts: 3, lastError: 'No se pudo dibujar el PDF' });
    expect(store.events('receipt.requested')).toHaveLength(3);
    expect([...store.invoices.values()][0].status).toBe('PAID');
  });

  it('no cuenta dos veces el mismo fallo', async () => {
    const event = failed();

    await handler.handle(event);
    await handler.handle(event);

    expect(receipt().attempts).toBe(2);
  });

  it('no depende del orden: un fallo atrasado no daña un recibo listo y un éxito tardío lo recupera', async () => {
    await handler.handle(generated());
    expect(await handler.handle(failed())).toBe('ignored');
    expect(receipt().status).toBe('READY');

    receipt().status = 'FAILED';
    expect(await handler.handle(generated())).toBe('ready');
  });

  it('rechaza mensajes ajenos sin marcarlos como procesados', async () => {
    const unknown = result('receipt.generated', { receiptId: randomUUID(), objectKey: 'x' });
    const foreignObject = result('receipt.generated', { objectKey: 'leases/otro.pdf' });
    const otherType = result('payment.registered');

    for (const event of [unknown, foreignObject, otherType]) {
      await expect(handler.handle(event)).rejects.toThrow();
    }
    expect(store.processed.size).toBe(0);
    expect(receipt().status).toBe('REQUESTED');
  });
});
