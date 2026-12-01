import type { PageRequest, Slice } from '../shared/paging';
import type { Payment } from './payment';

export interface PaymentWithParties {
  payment: Payment;
  tenantUserId: string;
  ownerUserId: string;
  period: string;
}

export interface PaymentFilter {
  invoiceId?: string;
  tenantUserId?: string;
}

export interface PaymentRepository {
  tryLockIdempotencyKey(key: string): Promise<boolean>;
  findByIdempotencyKey(key: string): Promise<Payment | undefined>;
  findById(id: string): Promise<PaymentWithParties | undefined>;
  listByInvoice(invoiceId: string): Promise<Payment[]>;
  search(filter: PaymentFilter, page: PageRequest): Promise<Slice<Payment>>;
  add(payment: Payment): void;
}
