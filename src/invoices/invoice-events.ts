import type { Invoice } from './invoice';

export function invoiceEventData(invoice: Invoice): Record<string, unknown> {
  return {
    invoiceId: invoice.id,
    leaseId: invoice.leaseId,
    tenantUserId: invoice.tenantUserId,
    ownerUserId: invoice.ownerUserId,
    period: invoice.period,
    totalAmount: invoice.totalAmount,
    dueDate: invoice.dueDate,
  };
}
