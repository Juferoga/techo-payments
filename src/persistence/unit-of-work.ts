import type { InvoiceRepository } from '../invoices/invoice-repository';
import type { LateFeeRateRepository } from '../late-fees/late-fee-rate-repository';
import type { OutboxRepository } from '../messaging/outbox-repository';
import type { ProcessedEventRepository } from '../messaging/processed-event-repository';
import type { PaymentRepository } from '../payments/payment-repository';
import type { ReceiptRepository } from '../receipts/receipt-repository';
import { ConcurrencyConflictError } from '../shared/errors';

export interface UnitOfWork {
  readonly invoices: InvoiceRepository;
  readonly payments: PaymentRepository;
  readonly receipts: ReceiptRepository;
  readonly lateFeeRates: LateFeeRateRepository;
  readonly outbox: OutboxRepository;
  readonly processedEvents: ProcessedEventRepository;
}

export interface TransactionRunner {
  run<T>(work: (unit: UnitOfWork) => Promise<T>): Promise<T>;
}

export async function retryOnConflict<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof ConcurrencyConflictError) || attempt >= attempts) {
        throw error;
      }
    }
  }
}
