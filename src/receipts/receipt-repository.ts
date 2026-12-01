import type { Receipt } from './receipt';

export interface ReceiptRepository {
  allocateNumber(year: number): Promise<string>;
  findByPaymentId(paymentId: string): Promise<Receipt | undefined>;
  lockById(id: string): Promise<Receipt | undefined>;
  lockByPaymentId(paymentId: string): Promise<Receipt | undefined>;
  add(receipt: Receipt): void;
  update(receipt: Receipt): void;
}
