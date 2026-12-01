import type { Lease, LeaseDirectory } from '../contracts/lease-directory';
import { currentContext } from '../context/request-context';
import { createEvent } from '../messaging/domain-event';
import type { TransactionRunner } from '../persistence/unit-of-work';
import { lastDayOfPeriod, toBogotaDate } from '../shared/bogota-time';
import type { Clock } from '../shared/clock';
import { InvoiceBuilder } from './invoice-builder';
import { invoiceEventData } from './invoice-events';

export interface GenerationSummary {
  created: number;
  skipped: number;
}

const coversPeriod = (lease: Lease, period: string) =>
  lease.startDate <= lastDayOfPeriod(period) && lease.endDate >= `${period}-01`;

export class InvoiceGenerationService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly leases: LeaseDirectory,
    private readonly clock: Clock,
  ) {}

  async generate(period: string): Promise<GenerationSummary> {
    const activeLeases = await this.leases.listActiveLeases();
    const summary: GenerationSummary = { created: 0, skipped: 0 };
    for (const lease of activeLeases) {
      const created = coversPeriod(lease, period) && (await this.issue(lease, period));
      summary[created ? 'created' : 'skipped'] += 1;
    }
    return summary;
  }

  private issue(lease: Lease, period: string): Promise<boolean> {
    const now = this.clock.now();
    const invoice = InvoiceBuilder.forLease(lease)
      .forPeriod(period)
      .issuedOn(toBogotaDate(now))
      .withRent()
      .build(now);
    return this.transactions.run(async (unit) => {
      const inserted = await unit.invoices.insertIfAbsent(invoice);
      if (inserted) {
        unit.outbox.add(createEvent('invoice.issued', invoiceEventData(invoice), currentContext(), now));
      }
      return inserted;
    });
  }
}
