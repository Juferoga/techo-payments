import type { Invoice } from '../invoices/invoice';
import type { Payment } from '../payments/payment';
import { toBogotaDateTime } from '../shared/bogota-time';
import type { Receipt } from './receipt';

export function receiptRequestedData(
  receipt: Receipt,
  payment: Pick<Payment, 'id' | 'invoiceId' | 'amount' | 'paidAt'>,
  invoice: Pick<Invoice, 'tenantUserId' | 'period'>,
): Record<string, unknown> {
  return {
    receiptId: receipt.id,
    receiptNumber: receipt.number,
    paymentId: payment.id,
    invoiceId: payment.invoiceId,
    tenantUserId: invoice.tenantUserId,
    period: invoice.period,
    amount: payment.amount,
    paidAt: toBogotaDateTime(payment.paidAt),
    objectKey: receipt.objectKey,
  };
}
