import { currentContext } from '../context/request-context';
import { selectLateFeeStrategy } from '../late-fees/late-fee-strategy';
import { createEvent } from '../messaging/domain-event';
import { retryOnConflict, TransactionRunner } from '../persistence/unit-of-work';
import { toBogotaDate } from '../shared/bogota-time';
import type { Clock } from '../shared/clock';
import { invoiceEventData } from './invoice-events';

export interface EvaluationSummary {
  evaluated: number;
  overdue: number;
}

export class OverdueEvaluationService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly clock: Clock,
  ) {}

  async evaluate(asOf = toBogotaDate(this.clock.now())): Promise<EvaluationSummary> {
    const { openIds, rate } = await this.transactions.run(async (unit) => ({
      openIds: await unit.invoices.listOpenIds(),
      rate: await unit.lateFeeRates.findEffective(asOf),
    }));
    const strategy = selectLateFeeStrategy(rate);
    let overdue = 0;
    for (const invoiceId of openIds) {
      const isOverdue = await retryOnConflict(() =>
        this.transactions.run(async (unit) => {
          const invoice = await unit.invoices.findById(invoiceId);
          if (!invoice?.isPastDue(asOf)) {
            return false;
          }
          const now = this.clock.now();
          const payments = await unit.payments.listByInvoice(invoiceId);
          const outcome = invoice.evaluateOverdue(asOf, strategy, payments, now);
          if (outcome.changed) {
            unit.invoices.update(invoice);
          }
          if (outcome.becameOverdue) {
            unit.outbox.add(
              createEvent('invoice.overdue', invoiceEventData(invoice), currentContext(), now),
            );
          }
          return true;
        }),
      );
      overdue += isOverdue ? 1 : 0;
    }
    return { evaluated: openIds.length, overdue };
  }
}
