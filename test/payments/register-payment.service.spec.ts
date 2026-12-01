import { describe, expect, it } from 'vitest';
import { RegisterPaymentCommand, RegisterPaymentService } from '../../src/payments/register-payment.service';
import { anInvoice, MutableClock } from '../support/fixtures';
import { InMemoryStore } from '../support/in-memory';

function setup(invoiceCount: number) {
  const store = new InMemoryStore();
  const invoices = Array.from({ length: invoiceCount }, () => anInvoice());
  invoices.forEach((invoice) => store.invoices.set(invoice.id, invoice));
  const clock = new MutableClock();
  const service = new RegisterPaymentService(store, clock);
  const command = (index: number, key: string): RegisterPaymentCommand => ({
    idempotencyKey: key,
    invoiceId: invoices[index].id,
    amount: 1_000,
    method: 'SIMULATED_CASH',
  });
  return { store, clock, service, command, invoices };
}

describe('registro de pagos con concurrencia', () => {
  it('responde 409 mientras la petición con la misma llave sigue en curso', async () => {
    const { store, service, command } = setup(1);

    const outcomes = await Promise.allSettled([
      service.register(command(0, 'misma')),
      service.register(command(0, 'misma')),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({
      reason: { status: 409, code: 'IDEMPOTENCY_KEY_IN_PROGRESS' },
    });
    expect(store.payments.size).toBe(1);
  });

  it('numera los recibos sin huecos ni repetidos y reinicia cada año de Bogotá', async () => {
    const { clock, service, command } = setup(8);

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => service.register(command(index, `llave-${index}`))),
    );
    clock.set('2027-01-01T04:59:00Z');
    const lastOfYear = await service.register(command(0, 'fin'));
    clock.set('2027-01-01T05:00:00Z');
    const firstOfNext = await service.register(command(1, 'inicio'));

    expect(results.map((result) => result.receipt.number).sort()).toEqual(
      Array.from({ length: 8 }, (_, index) => `TECHO-2026-00000${index + 1}`),
    );
    expect(lastOfYear.receipt.number).toBe('TECHO-2026-000009');
    expect(firstOfNext.receipt.number).toBe('TECHO-2027-000001');
  });

  it('no pierde abonos simultáneos sobre la misma cuenta', async () => {
    const { store, service, command, invoices } = setup(1);

    await Promise.all(['a', 'b', 'c'].map((key) => service.register(command(0, key))));

    expect(store.invoices.get(invoices[0].id)).toMatchObject({ paidAmount: 3_000, version: 3 });
    expect(new Set([...store.receipts.values()].map((receipt) => receipt.number)).size).toBe(3);
  });
});
