import { Invoice, InvoiceState } from '../../src/invoices/invoice';
import type { InvoiceFilter } from '../../src/invoices/invoice-repository';
import type { LateFeeRate } from '../../src/late-fees/late-fee-rate';
import type { EventEnvelope } from '../../src/messaging/domain-event';
import type { Payment } from '../../src/payments/payment';
import type { TransactionRunner, UnitOfWork } from '../../src/persistence/unit-of-work';
import { Receipt, ReceiptState } from '../../src/receipts/receipt';
import { nextReceiptNumber, receiptNumberPrefix } from '../../src/receipts/receipt-number';
import { ConcurrencyConflictError } from '../../src/shared/errors';
import type { PageRequest } from '../../src/shared/paging';

export interface OutboxRecord {
  event: EventEnvelope;
  publishedAt?: Date;
  attempts: number;
  lastError?: string;
}

const copyInvoice = (state: InvoiceState) =>
  new Invoice({ ...state, items: state.items.map((item) => ({ ...item })) });
const copyReceipt = (state: ReceiptState) => new Receipt({ ...state });
const slice = <T>(items: T[], { page, size }: PageRequest) => ({
  items: items.slice(page * size, (page + 1) * size),
  total: items.length,
});

export class InMemoryStore implements TransactionRunner {
  readonly invoices = new Map<string, Invoice>();
  readonly payments = new Map<string, Payment>();
  readonly receipts = new Map<string, Receipt>();
  readonly rates = new Map<string, number>();
  readonly outbox: OutboxRecord[] = [];
  readonly processed = new Set<string>();
  private readonly heldLocks = new Set<string>();
  private readonly queues = new Map<string, Promise<void>>();

  events(type: string): EventEnvelope[] {
    return this.outbox.map((record) => record.event).filter((event) => event.eventType === type);
  }

  async run<T>(work: (unit: UnitOfWork) => Promise<T>): Promise<T> {
    const checks: (() => void)[] = [];
    const writes: (() => void)[] = [];
    const releases: (() => void)[] = [];
    try {
      const result = await work(this.unit(checks, writes, releases));
      checks.forEach((check) => check());
      writes.forEach((write) => write());
      return result;
    } finally {
      releases.forEach((release) => release());
    }
  }

  private async waitFor(name: string): Promise<() => void> {
    const previous = this.queues.get(name) ?? Promise.resolve();
    let release!: () => void;
    this.queues.set(name, new Promise<void>((resolve) => (release = resolve)));
    await previous;
    return release;
  }

  private withParties(payment: Payment) {
    const invoice = this.invoices.get(payment.invoiceId)!;
    const { tenantUserId, ownerUserId, period } = invoice;
    return { payment, tenantUserId, ownerUserId, period };
  }

  private unit(checks: (() => void)[], writes: (() => void)[], releases: (() => void)[]): UnitOfWork {
    const dirty = new Set<object>();
    const findReceipt = (predicate: (receipt: Receipt) => boolean) => {
      const found = [...this.receipts.values()].find(predicate);
      return found && copyReceipt(found);
    };
    const matches = (invoice: Invoice, filter: InvoiceFilter) =>
      (['tenantUserId', 'ownerUserId', 'leaseId', 'status', 'period'] as const).every(
        (field) => filter[field] === undefined || invoice[field] === filter[field],
      ) &&
      (!filter.dueWindow ||
        (invoice.status !== 'PAID' &&
          invoice.dueDate >= filter.dueWindow.from &&
          invoice.dueDate <= filter.dueWindow.to));
    return {
      invoices: {
        findById: async (id) => {
          const found = this.invoices.get(id);
          return found && copyInvoice(found);
        },
        search: async (filter, page) =>
          slice(
            [...this.invoices.values()].filter((invoice) => matches(invoice, filter)).map(copyInvoice),
            page,
          ),
        listOpenIds: async () =>
          [...this.invoices.values()].filter((invoice) => invoice.status !== 'PAID').map(({ id }) => id),
        balanceOf: async (tenantUserId, today) => {
          const open = [...this.invoices.values()].filter(
            (invoice) => invoice.tenantUserId === tenantUserId && invoice.status !== 'PAID',
          );
          const total = (list: Invoice[]) => list.reduce((sum, invoice) => sum + invoice.pendingAmount, 0);
          return {
            pendingAmount: total(open),
            overdueAmount: total(open.filter((invoice) => invoice.status === 'OVERDUE')),
            openInvoices: open.length,
            nextDueDate: open
              .filter((invoice) => invoice.status !== 'OVERDUE' && invoice.dueDate >= today)
              .map((invoice) => invoice.dueDate)
              .sort()[0],
          };
        },
        insertIfAbsent: async (invoice) => {
          const exists = [...this.invoices.values()].some(
            (other) => other.leaseId === invoice.leaseId && other.period === invoice.period,
          );
          if (!exists) {
            writes.push(() => this.invoices.set(invoice.id, copyInvoice(invoice)));
          }
          return !exists;
        },
        update: (invoice) => {
          if (dirty.has(invoice)) {
            return;
          }
          dirty.add(invoice);
          checks.push(() => {
            if (this.invoices.get(invoice.id)?.version !== invoice.version) {
              throw new ConcurrencyConflictError();
            }
          });
          writes.push(() =>
            this.invoices.set(invoice.id, copyInvoice({ ...invoice, version: invoice.version + 1 })),
          );
        },
      },
      payments: {
        tryLockIdempotencyKey: async (key) => {
          if (this.heldLocks.has(key)) {
            return false;
          }
          this.heldLocks.add(key);
          releases.push(() => this.heldLocks.delete(key));
          return true;
        },
        findByIdempotencyKey: async (key) =>
          [...this.payments.values()].find((payment) => payment.idempotencyKey === key),
        findById: async (id) => {
          const payment = this.payments.get(id);
          return payment && this.withParties(payment);
        },
        listByInvoice: async (invoiceId) =>
          [...this.payments.values()].filter((payment) => payment.invoiceId === invoiceId),
        search: async (filter, page) =>
          slice(
            [...this.payments.values()].filter(
              (payment) =>
                (!filter.invoiceId || payment.invoiceId === filter.invoiceId) &&
                (!filter.tenantUserId || this.withParties(payment).tenantUserId === filter.tenantUserId),
            ),
            page,
          ),
        add: (payment) => void writes.push(() => this.payments.set(payment.id, payment)),
      },
      receipts: {
        allocateNumber: async (year) => {
          releases.push(await this.waitFor(`receipts-${year}`));
          const last = [...this.receipts.values()]
            .map((receipt) => receipt.number)
            .filter((number) => number.startsWith(receiptNumberPrefix(year)))
            .sort()
            .at(-1);
          return nextReceiptNumber(year, last);
        },
        findByPaymentId: async (paymentId) => findReceipt((receipt) => receipt.paymentId === paymentId),
        lockById: async (id) => findReceipt((receipt) => receipt.id === id),
        lockByPaymentId: async (paymentId) => findReceipt((receipt) => receipt.paymentId === paymentId),
        add: (receipt) => void writes.push(() => this.receipts.set(receipt.id, copyReceipt(receipt))),
        update: (receipt) => void writes.push(() => this.receipts.set(receipt.id, copyReceipt(receipt))),
      },
      lateFeeRates: {
        list: async () => this.sortedRates(),
        findEffective: async (date) =>
          this.sortedRates()
            .filter((rate) => rate.validFrom <= date)
            .at(-1),
        save: async (rate) => void writes.push(() => this.rates.set(rate.validFrom, rate.monthlyRate)),
      },
      outbox: {
        add: (event) => void writes.push(() => this.outbox.push({ event, attempts: 0 })),
        lockPending: async (limit) =>
          this.outbox
            .filter((record) => !record.publishedAt)
            .slice(0, limit)
            .map((record) => record.event),
        markPublished: async (eventId, publishedAt) =>
          this.mark(eventId, { publishedAt, lastError: undefined }),
        markFailed: async (eventId, lastError) => this.mark(eventId, { lastError }),
      },
      processedEvents: {
        claim: async (eventId) => {
          if (this.processed.has(eventId)) {
            return false;
          }
          writes.push(() => this.processed.add(eventId));
          return true;
        },
      },
    };
  }

  private sortedRates(): LateFeeRate[] {
    return [...this.rates]
      .map(([validFrom, monthlyRate]) => ({ validFrom, monthlyRate }))
      .sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  }

  private mark(eventId: string, changes: Partial<OutboxRecord>): void {
    const record = this.outbox.find((candidate) => candidate.event.eventId === eventId)!;
    Object.assign(record, changes, { attempts: record.attempts + 1 });
  }
}
