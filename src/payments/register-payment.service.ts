import { randomBytes, randomUUID } from 'node:crypto';
import { currentContext } from '../context/request-context';
import { createEvent } from '../messaging/domain-event';
import { retryOnConflict, TransactionRunner, UnitOfWork } from '../persistence/unit-of-work';
import { Receipt } from '../receipts/receipt';
import { receiptRequestedData } from '../receipts/receipt-events';
import { toBogotaDate } from '../shared/bogota-time';
import type { Clock } from '../shared/clock';
import { ConflictError, NotFoundError, RuleViolationError } from '../shared/errors';
import { hashRequest } from './idempotency';
import { Payment, PaymentMethod, paymentView, RegistrationResult } from './payment';

export interface RegisterPaymentCommand {
  idempotencyKey: string;
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  reference?: string;
}

export class RegisterPaymentService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly clock: Clock,
  ) {}

  register(command: RegisterPaymentCommand): Promise<RegistrationResult> {
    const { invoiceId, amount, method, reference } = command;
    const requestHash = hashRequest([invoiceId, amount, method, reference ?? null]);
    return retryOnConflict(() =>
      this.transactions.run(async (unit) => {
        const completed = await this.originalResponse(unit, command.idempotencyKey, requestHash);
        if (completed) {
          return completed;
        }
        if (!(await unit.payments.tryLockIdempotencyKey(command.idempotencyKey))) {
          throw new ConflictError(
            'Ya estamos procesando un pago con esta Idempotency-Key. Espera y vuelve a intentarlo.',
            'IDEMPOTENCY_KEY_IN_PROGRESS',
          );
        }
        return (
          (await this.originalResponse(unit, command.idempotencyKey, requestHash)) ??
          this.recordPayment(unit, command, requestHash)
        );
      }),
    );
  }

  private async originalResponse(
    unit: UnitOfWork,
    idempotencyKey: string,
    requestHash: string,
  ): Promise<RegistrationResult | undefined> {
    const existing = await unit.payments.findByIdempotencyKey(idempotencyKey);
    if (existing && existing.requestHash !== requestHash) {
      throw new RuleViolationError(
        'Ya usaste esta Idempotency-Key con otros datos. Envía una llave nueva.',
        'IDEMPOTENCY_KEY_REUSED',
      );
    }
    return existing?.responseBody;
  }

  private async recordPayment(
    unit: UnitOfWork,
    command: RegisterPaymentCommand,
    requestHash: string,
  ): Promise<RegistrationResult> {
    const paidAt = this.clock.now();
    const receiptNumber = await unit.receipts.allocateNumber(Number(toBogotaDate(paidAt).slice(0, 4)));
    const invoice = await unit.invoices.findById(command.invoiceId);
    if (!invoice) {
      throw new NotFoundError('No encontramos la cuenta de cobro.', 'INVOICE_NOT_FOUND');
    }
    invoice.applyPayment(command.amount, paidAt);

    const details = {
      id: randomUUID(),
      invoiceId: invoice.id,
      amount: command.amount,
      method: command.method,
      reference: command.reference ?? `SIM-${randomBytes(6).toString('hex').toUpperCase()}`,
      paidAt,
    };
    const receipt = Receipt.request(details.id, receiptNumber, paidAt);
    const response: RegistrationResult = {
      payment: paymentView(details),
      invoice: { status: invoice.status, pendingAmount: invoice.pendingAmount },
      receipt: { id: receipt.id, number: receipt.number, status: receipt.status },
    };
    const payment: Payment = {
      ...details,
      idempotencyKey: command.idempotencyKey,
      requestHash,
      responseBody: response,
    };

    unit.invoices.update(invoice);
    unit.payments.add(payment);
    unit.receipts.add(receipt);
    const context = currentContext();
    unit.outbox.add(
      createEvent(
        'payment.registered',
        {
          paymentId: payment.id,
          invoiceId: invoice.id,
          tenantUserId: invoice.tenantUserId,
          ownerUserId: invoice.ownerUserId,
          amount: payment.amount,
          paidAt: response.payment.paidAt,
        },
        context,
        paidAt,
      ),
    );
    unit.outbox.add(
      createEvent(
        'receipt.requested',
        receiptRequestedData(receipt, payment, invoice),
        context,
        paidAt,
      ),
    );
    return response;
  }
}
