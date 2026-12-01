import { randomUUID } from 'node:crypto';
import type { Lease } from '../../src/contracts/lease-directory';
import { InvoiceBuilder } from '../../src/invoices/invoice-builder';
import type { Logger } from '../../src/shared/logger';

export const aLease = (overrides: Partial<Lease> = {}): Lease => ({
  id: randomUUID(),
  unitId: randomUUID(),
  unitCode: '101',
  buildingName: 'Edificio de Prueba',
  tenantUserId: 'inquilino.demo',
  ownerUserId: 'propietario.demo',
  rentAmount: 900_000,
  paymentDay: 5,
  startDate: '2026-01-01',
  endDate: '2027-12-31',
  ...overrides,
});

export const anInvoice = (overrides: Partial<Lease> = {}, period = '2026-12') =>
  InvoiceBuilder.forLease(aLease(overrides))
    .forPeriod(period)
    .issuedOn('2026-12-01')
    .withRent()
    .build(new Date('2026-12-01T12:00:00Z'));

export class MutableClock {
  constructor(private instant = new Date('2026-12-01T15:00:00.000Z')) {}

  now(): Date {
    return this.instant;
  }

  set(iso: string): void {
    this.instant = new Date(iso);
  }
}

export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };
