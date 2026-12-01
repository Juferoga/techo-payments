import { toBogotaDateTime } from '../shared/bogota-time';

export const PAYMENT_METHODS = ['SIMULATED_TRANSFER', 'SIMULATED_CARD', 'SIMULATED_CASH'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface Payment {
  id: string;
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  reference: string;
  idempotencyKey: string;
  requestHash: string;
  responseBody: RegistrationResult;
  paidAt: Date;
}

export interface PaymentView {
  id: string;
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  reference: string;
  paidAt: string;
}

export interface RegistrationResult {
  payment: PaymentView;
  invoice: { status: string; pendingAmount: number };
  receipt: { id: string; number: string; status: string };
}

export function paymentView(
  payment: Pick<Payment, 'id' | 'invoiceId' | 'amount' | 'method' | 'reference' | 'paidAt'>,
): PaymentView {
  return {
    id: payment.id,
    invoiceId: payment.invoiceId,
    amount: payment.amount,
    method: payment.method,
    reference: payment.reference,
    paidAt: toBogotaDateTime(payment.paidAt),
  };
}
