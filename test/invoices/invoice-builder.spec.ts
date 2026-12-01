import { describe, expect, it } from 'vitest';
import { InvoiceBuilder } from '../../src/invoices/invoice-builder';
import { aLease } from '../support/fixtures';

describe('InvoiceBuilder', () => {
  it('arma la cuenta del periodo con vencimiento en el día de pago', () => {
    const lease = aLease({ paymentDay: 7 });

    const invoice = InvoiceBuilder.forLease(lease)
      .forPeriod('2027-02')
      .issuedOn('2027-02-01')
      .withRent()
      .build(new Date());

    expect(invoice).toMatchObject({
      leaseId: lease.id,
      dueDate: '2027-02-07',
      totalAmount: 900_000,
      pendingAmount: 900_000,
      status: 'PENDING',
    });
    expect(invoice.items.map(({ concept, amount }) => [concept, amount])).toEqual([['RENT', 900_000]]);
  });

  it('no deja construir una cuenta incompleta', () => {
    const builder = () => InvoiceBuilder.forLease(aLease());

    expect(() => builder().withRent()).toThrow('periodo');
    expect(() => builder().forPeriod('2026-12').withRent().build(new Date())).toThrow('emisión');
    expect(() => builder().forPeriod('2026-12').issuedOn('2026-12-01').build(new Date())).toThrow('concepto');
  });
});
