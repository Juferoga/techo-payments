import { randomUUID } from 'node:crypto';
import { ArrearsPeriod, arrearsPeriods, Installment } from '../late-fees/arrears-periods';
import type { LateFeeStrategy } from '../late-fees/late-fee-strategy';
import { RuleViolationError } from '../shared/errors';

export const INVOICE_STATUSES = ['PENDING', 'PARTIAL', 'PAID', 'OVERDUE'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type InvoiceConcept = 'RENT' | 'LATE_INTEREST' | 'OTHER';

export interface InvoiceItem {
  id: string;
  concept: InvoiceConcept;
  description: string;
  amount: number;
}

export interface InvoiceState {
  id: string;
  leaseId: string;
  unitId: string;
  tenantUserId: string;
  ownerUserId: string;
  period: string;
  issueDate: string;
  dueDate: string;
  totalAmount: number;
  paidAmount: number;
  status: InvoiceStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  items: InvoiceItem[];
}

export interface OverdueOutcome {
  changed: boolean;
  becameOverdue: boolean;
}

export interface Invoice extends InvoiceState {}

export class Invoice {
  constructor(state: InvoiceState) {
    Object.assign(this, state);
  }

  get pendingAmount(): number {
    return this.totalAmount - this.paidAmount;
  }

  get rentAmount(): number {
    return this.items
      .filter((item) => item.concept === 'RENT')
      .reduce((sum, item) => sum + item.amount, 0);
  }

  isPastDue(date: string): boolean {
    return this.status !== 'PAID' && this.dueDate < date;
  }

  applyPayment(amount: number, now: Date): void {
    if (amount > this.pendingAmount) {
      throw new RuleViolationError(
        `El pago supera el saldo pendiente de la cuenta, que es de ${this.pendingAmount} pesos.`,
        'PAYMENT_EXCEEDS_BALANCE',
      );
    }
    this.paidAmount += amount;
    if (this.pendingAmount === 0) {
      this.status = 'PAID';
    } else if (this.status !== 'OVERDUE') {
      this.status = 'PARTIAL';
    }
    this.updatedAt = now;
  }

  evaluateOverdue(
    asOf: string,
    strategy: LateFeeStrategy,
    installments: readonly Installment[],
    now: Date,
  ): OverdueOutcome {
    if (!this.isPastDue(asOf)) {
      return { changed: false, becameOverdue: false };
    }
    const periods = arrearsPeriods(this.rentAmount, this.dueDate, asOf, installments);
    const interestChanged = this.replaceLateInterest(strategy, periods);
    const becameOverdue = this.status !== 'OVERDUE';
    this.status = 'OVERDUE';
    const changed = interestChanged || becameOverdue;
    if (changed) {
      this.updatedAt = now;
    }
    return { changed, becameOverdue };
  }

  private replaceLateInterest(strategy: LateFeeStrategy, periods: ArrearsPeriod[]): boolean {
    const current = this.items.find((item) => item.concept === 'LATE_INTEREST');
    const others = this.items.filter((item) => item.concept !== 'LATE_INTEREST');
    const otherCharges = others.reduce((sum, item) => sum + item.amount, 0);
    const amount = Math.max(strategy.interestFor(periods), this.paidAmount - otherCharges);
    const daysLate = periods.reduce((sum, period) => sum + period.days, 0);
    const description = `Interés de mora por ${daysLate} días de atraso`;
    if (amount === (current?.amount ?? 0) && (!current || current.description === description)) {
      return false;
    }
    this.items =
      amount > 0
        ? [...others, { id: current?.id ?? randomUUID(), concept: 'LATE_INTEREST', description, amount }]
        : others;
    this.totalAmount = otherCharges + Math.max(0, amount);
    return true;
  }
}
