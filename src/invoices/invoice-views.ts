import type { Invoice } from './invoice';

export function invoiceView(invoice: Invoice) {
  return {
    id: invoice.id,
    leaseId: invoice.leaseId,
    unitId: invoice.unitId,
    tenantUserId: invoice.tenantUserId,
    ownerUserId: invoice.ownerUserId,
    period: invoice.period,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    totalAmount: invoice.totalAmount,
    paidAmount: invoice.paidAmount,
    pendingAmount: invoice.pendingAmount,
    status: invoice.status,
  };
}
