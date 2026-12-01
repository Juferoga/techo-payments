import { currentContext } from '../context/request-context';
import { createEvent } from '../messaging/domain-event';
import type { TransactionRunner, UnitOfWork } from '../persistence/unit-of-work';
import type { Clock } from '../shared/clock';
import { NotFoundError } from '../shared/errors';
import { Receipt } from './receipt';
import { receiptRequestedData } from './receipt-events';
import type { ReceiptLinks } from './receipt-links';

export interface ReceiptView {
  id: string;
  paymentId: string;
  number: string;
  status: string;
  downloadUrl?: string;
}

const notFound = () => new NotFoundError('No encontramos un recibo para ese pago.', 'RECEIPT_NOT_FOUND');

export async function requestReceiptAgain(unit: UnitOfWork, receipt: Receipt, now: Date): Promise<void> {
  const found = await unit.payments.findById(receipt.paymentId);
  if (!found) {
    throw new Error(`El recibo ${receipt.id} no tiene pago.`);
  }
  unit.outbox.add(
    createEvent(
      'receipt.requested',
      receiptRequestedData(receipt, found.payment, found),
      currentContext(),
      now,
    ),
  );
}

export class ReceiptService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly links: ReceiptLinks,
    private readonly clock: Clock,
  ) {}

  async findByPayment(paymentId: string): Promise<ReceiptView> {
    const receipt = await this.transactions.run((unit) => unit.receipts.findByPaymentId(paymentId));
    if (!receipt) {
      throw notFound();
    }
    return this.view(receipt);
  }

  async retry(paymentId: string): Promise<ReceiptView> {
    const receipt = await this.transactions.run(async (unit) => {
      const found = await unit.receipts.lockByPaymentId(paymentId);
      if (!found) {
        throw notFound();
      }
      const now = this.clock.now();
      found.retryManually(now);
      unit.receipts.update(found);
      await requestReceiptAgain(unit, found, now);
      return found;
    });
    return this.view(receipt);
  }

  private async view(receipt: Receipt): Promise<ReceiptView> {
    const { id, paymentId, number, status } = receipt;
    const downloadUrl = status === 'READY' ? await this.links.downloadUrl(receipt) : undefined;
    return { id, paymentId, number, status, downloadUrl };
  }
}
