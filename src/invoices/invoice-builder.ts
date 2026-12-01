import { randomUUID } from 'node:crypto';
import type { Lease } from '../contracts/lease-directory';
import { Invoice, InvoiceItem } from './invoice';

export class InvoiceBuilder {
  private period?: string;
  private issueDate?: string;
  private readonly items: InvoiceItem[] = [];

  private constructor(private readonly lease: Lease) {}

  static forLease(lease: Lease): InvoiceBuilder {
    return new InvoiceBuilder(lease);
  }

  forPeriod(period: string): this {
    this.period = period;
    return this;
  }

  issuedOn(date: string): this {
    this.issueDate = date;
    return this;
  }

  withRent(): this {
    this.items.push({
      id: randomUUID(),
      concept: 'RENT',
      description: `Canon de ${this.requiredPeriod()}, ${this.lease.buildingName}, unidad ${this.lease.unitCode}`,
      amount: this.lease.rentAmount,
    });
    return this;
  }

  build(now: Date): Invoice {
    const period = this.requiredPeriod();
    if (!this.issueDate) {
      throw new Error('La cuenta de cobro necesita fecha de emisión.');
    }
    if (this.items.length === 0) {
      throw new Error('La cuenta de cobro necesita al menos un concepto.');
    }
    return new Invoice({
      id: randomUUID(),
      leaseId: this.lease.id,
      unitId: this.lease.unitId,
      tenantUserId: this.lease.tenantUserId,
      ownerUserId: this.lease.ownerUserId,
      period,
      issueDate: this.issueDate,
      dueDate: `${period}-${String(this.lease.paymentDay).padStart(2, '0')}`,
      totalAmount: this.items.reduce((sum, item) => sum + item.amount, 0),
      paidAmount: 0,
      status: 'PENDING',
      version: 0,
      createdAt: now,
      updatedAt: now,
      items: [...this.items],
    });
  }

  private requiredPeriod(): string {
    if (!this.period) {
      throw new Error('La cuenta de cobro necesita un periodo.');
    }
    return this.period;
  }
}
