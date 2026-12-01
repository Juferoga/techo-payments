import { currentContext } from '../context/request-context';
import { createEvent, EventEnvelope, InvalidMessageError } from '../messaging/domain-event';
import { TransactionRunner, UnitOfWork } from '../persistence/unit-of-work';
import type { Clock } from '../shared/clock';
import { uuid } from '../shared/validation';
import type { Receipt } from './receipt';
import { requestReceiptAgain } from './receipt.service';

export type ConsumptionOutcome = 'ready' | 'retry' | 'exhausted' | 'ignored' | 'duplicate';

type ReceiptResult = { receiptId: string; paymentId: string } & (
  | { kind: 'generated'; objectKey: string }
  | { kind: 'failed'; reason: string }
);

function readResult({ eventType, data }: EventEnvelope): ReceiptResult {
  const receiptId = uuid(data['receiptId']);
  const paymentId = uuid(data['paymentId']);
  if ('value' in receiptId && 'value' in paymentId) {
    const ids = { receiptId: receiptId.value, paymentId: paymentId.value };
    if (eventType === 'receipt.generated' && typeof data['objectKey'] === 'string') {
      return { ...ids, kind: 'generated', objectKey: data['objectKey'] };
    }
    if (eventType === 'receipt.failed' && typeof data['reason'] === 'string') {
      return { ...ids, kind: 'failed', reason: data['reason'] };
    }
  }
  throw new InvalidMessageError(`El evento ${eventType} no es un resultado de recibo válido.`);
}

export class ReceiptResultsHandler {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly clock: Clock,
  ) {}

  async handle(event: EventEnvelope): Promise<ConsumptionOutcome> {
    const result = readResult(event);
    return this.transactions.run(async (unit) => {
      const now = this.clock.now();
      if (!(await unit.processedEvents.claim(event.eventId, now))) {
        return 'duplicate';
      }
      const receipt = await unit.receipts.lockById(result.receiptId);
      if (!receipt || receipt.paymentId !== result.paymentId) {
        throw new InvalidMessageError(`No hay un recibo ${result.receiptId} para ese pago.`);
      }
      if (result.kind === 'generated') {
        return this.complete(unit, receipt, result.objectKey, now);
      }
      const outcome = receipt.registerFailure(result.reason, now);
      if (outcome !== 'ignored') {
        unit.receipts.update(receipt);
      }
      if (outcome === 'retry') {
        await requestReceiptAgain(unit, receipt, now);
      }
      return outcome;
    });
  }

  private async complete(
    unit: UnitOfWork,
    receipt: Receipt,
    objectKey: string,
    now: Date,
  ): Promise<ConsumptionOutcome> {
    if (objectKey !== receipt.objectKey) {
      throw new InvalidMessageError(`El objeto del recibo ${receipt.id} no es el esperado.`);
    }
    if (!receipt.markReady(now)) {
      return 'ignored';
    }
    const found = await unit.payments.findById(receipt.paymentId);
    if (!found) {
      throw new Error(`El recibo ${receipt.id} no tiene pago.`);
    }
    unit.receipts.update(receipt);
    unit.outbox.add(
      createEvent(
        'receipt.ready',
        {
          receiptId: receipt.id,
          receiptNumber: receipt.number,
          paymentId: receipt.paymentId,
          tenantUserId: found.tenantUserId,
          objectKey: receipt.objectKey,
        },
        currentContext(),
        now,
      ),
    );
    return 'ready';
  }
}
