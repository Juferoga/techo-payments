import { randomUUID } from 'node:crypto';
import { ConflictError } from '../shared/errors';

export const MAX_AUTOMATIC_ATTEMPTS = 3;

export type ReceiptStatus = 'REQUESTED' | 'READY' | 'FAILED';

export interface ReceiptState {
  id: string;
  paymentId: string;
  number: string;
  objectKey: string;
  status: ReceiptStatus;
  attempts: number;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type FailureOutcome = 'retry' | 'exhausted' | 'ignored';

export interface Receipt extends ReceiptState {}

export const receiptObjectKey = (paymentId: string) => `receipts/${paymentId}.pdf`;

export class Receipt {
  constructor(state: ReceiptState) {
    Object.assign(this, state);
  }

  static request(paymentId: string, number: string, now: Date): Receipt {
    return new Receipt({
      id: randomUUID(),
      paymentId,
      number,
      objectKey: receiptObjectKey(paymentId),
      status: 'REQUESTED',
      attempts: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  markReady(now: Date): boolean {
    if (this.status === 'READY') {
      return false;
    }
    this.status = 'READY';
    this.lastError = undefined;
    this.updatedAt = now;
    return true;
  }

  registerFailure(reason: string, now: Date): FailureOutcome {
    if (this.status !== 'REQUESTED') {
      return 'ignored';
    }
    this.lastError = reason.slice(0, 500);
    this.updatedAt = now;
    if (this.attempts < MAX_AUTOMATIC_ATTEMPTS) {
      this.attempts += 1;
      return 'retry';
    }
    this.status = 'FAILED';
    return 'exhausted';
  }

  retryManually(now: Date): void {
    if (this.status !== 'FAILED') {
      throw new ConflictError('Solo puedes reintentar un recibo fallido.', 'RECEIPT_NOT_FAILED');
    }
    this.status = 'REQUESTED';
    this.attempts += 1;
    this.updatedAt = now;
  }
}
