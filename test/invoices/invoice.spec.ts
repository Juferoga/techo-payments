import { describe, expect, it } from 'vitest';
import { selectLateFeeStrategy } from '../../src/late-fees/late-fee-strategy';
import type { Installment } from '../../src/late-fees/arrears-periods';
import { anInvoice } from '../support/fixtures';

const twoPercent = selectLateFeeStrategy({ validFrom: '2026-01-01', monthlyRate: 0.02 });
const noRate = selectLateFeeStrategy(undefined);
const noon = (date: string) => new Date(`${date}T17:00:00Z`);

function aLedger() {
  const invoice = anInvoice();
  const installments: Installment[] = [];
  return {
    invoice,
    pay(amount: number, paidAt: Date) {
      invoice.applyPayment(amount, paidAt);
      installments.push({ amount, paidAt });
    },
    evaluate: (asOf: string, strategy = twoPercent) =>
      invoice.evaluateOverdue(asOf, strategy, installments, new Date()),
    interest: () => invoice.items.filter((item) => item.concept === 'LATE_INTEREST'),
  };
}

describe('cuenta de cobro', () => {
  it('no entra en mora el día del vencimiento', () => {
    const { invoice, evaluate } = aLedger();

    expect(evaluate('2026-12-05')).toEqual({ changed: false, becameOverdue: false });
    expect(invoice.status).toBe('PENDING');
  });

  it('al reevaluar conserva un solo ítem, no cambia nada con la misma fecha y avisa la mora una vez', () => {
    const { invoice, evaluate, interest } = aLedger();

    const first = evaluate('2026-12-20');
    const [firstItem] = interest();
    const repeated = [evaluate('2026-12-20'), evaluate('2026-12-20')];
    const later = evaluate('2027-01-04');

    expect(first.becameOverdue).toBe(true);
    expect(repeated).toEqual(Array(2).fill({ changed: false, becameOverdue: false }));
    expect(later).toEqual({ changed: true, becameOverdue: false });
    expect(interest()).toEqual([expect.objectContaining({ id: firstItem.id, amount: 18_000 })]);
    expect(invoice.totalAmount).toBe(918_000);
  });

  it('cobra cada tramo con su saldo cuando hay un abono a mitad de la mora', () => {
    const { invoice, pay, evaluate, interest } = aLedger();
    evaluate('2026-12-15');
    expect(interest()[0].amount).toBe(6_000);

    pay(300_000, noon('2026-12-15'));
    evaluate('2026-12-15');
    expect(interest()[0].amount).toBe(6_000);
    evaluate('2026-12-25');

    expect(interest()[0]).toMatchObject({ amount: 10_000, description: 'Interés de mora por 20 días de atraso' });
    expect(invoice).toMatchObject({ totalAmount: 910_000, pendingAmount: 610_000, status: 'OVERDUE' });
  });

  it('encadena varios abonos: anteriores al vencimiento, del mismo día y desordenados', () => {
    const { invoice, pay, evaluate, interest } = aLedger();
    pay(150_000, noon('2026-12-02'));
    pay(150_000, noon('2026-12-05'));
    pay(100_000, new Date('2026-12-16T04:59:00Z'));
    pay(100_000, noon('2026-12-15'));
    pay(200_000, noon('2026-12-20'));

    evaluate('2026-12-30');

    expect(interest()[0].amount).toBe(Math.round(((600_000 * 10 + 400_000 * 5 + 200_000 * 10) * 0.02) / 30));
    expect(invoice.pendingAmount).toBe(200_000 + 6_667);
  });

  it('con el canon pagado cobra la mora hasta ese día y las reevaluaciones ya no la mueven', () => {
    const { invoice, pay, evaluate, interest } = aLedger();
    evaluate('2026-12-15');
    pay(900_000, noon('2026-12-20'));

    const catchUp = evaluate('2026-12-31');
    const repeated = [evaluate('2027-03-01'), evaluate('2027-06-01')];

    expect(catchUp.changed).toBe(true);
    expect(repeated.map((outcome) => outcome.changed)).toEqual([false, false]);
    expect(interest()).toEqual([expect.objectContaining({ amount: 9_000 })]);
    expect(invoice).toMatchObject({ pendingAmount: 9_000, status: 'OVERDUE' });
  });

  it('queda pagada con el pago total y no vuelve a causar interés', () => {
    const { invoice, pay, evaluate, interest } = aLedger();
    evaluate('2026-12-20');
    pay(909_000, noon('2026-12-20'));

    expect(evaluate('2027-06-01')).toEqual({ changed: false, becameOverdue: false });
    expect(invoice).toMatchObject({ pendingAmount: 0, status: 'PAID', totalAmount: 909_000 });
    expect(interest()[0].amount).toBe(9_000);
  });

  it('nunca baja el interés por debajo de lo que ya se abonó a él', () => {
    const { invoice, pay, evaluate, interest } = aLedger();
    evaluate('2027-01-04');
    pay(910_000, noon('2027-01-04'));

    evaluate('2027-01-10', noRate);

    expect(interest()[0].amount).toBe(10_000);
    expect(invoice).toMatchObject({ totalAmount: 910_000, paidAmount: 910_000, pendingAmount: 0 });
  });

  it('marca mora sin agregar interés cuando no hay tasa', () => {
    const { invoice, evaluate, interest } = aLedger();

    evaluate('2026-12-20', noRate);

    expect(invoice.status).toBe('OVERDUE');
    expect(interest()).toEqual([]);
    expect(invoice.totalAmount).toBe(900_000);
  });

  it('pasa a parcial y a pagada, y rechaza pagos mayores que el saldo', () => {
    const { invoice, evaluate } = aLedger();

    invoice.applyPayment(100_000, new Date());
    expect(invoice.status).toBe('PARTIAL');
    expect(() => invoice.applyPayment(800_001, new Date())).toThrow('800000 pesos');
    invoice.applyPayment(800_000, new Date());

    expect(invoice.status).toBe('PAID');
    expect(evaluate('2027-06-01').changed).toBe(false);
  });
});
