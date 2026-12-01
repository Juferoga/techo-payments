import { PostgresInvoiceRepository } from '../invoices/postgres-invoice-repository';
import { PostgresLateFeeRateRepository } from '../late-fees/postgres-late-fee-rate-repository';
import { PostgresOutboxRepository } from '../messaging/postgres-outbox-repository';
import { PostgresProcessedEventRepository } from '../messaging/postgres-processed-event-repository';
import { PostgresPaymentRepository } from '../payments/postgres-payment-repository';
import { PostgresReceiptRepository } from '../receipts/postgres-receipt-repository';
import { ConcurrencyConflictError } from '../shared/errors';
import { ChangeTracker } from './change-tracker';
import type { SqlClient, SqlPool } from './sql-client';
import type { TransactionRunner, UnitOfWork } from './unit-of-work';

const RETRYABLE_SQL_STATES = new Set(['23505', '40001', '40P01', '55P03']);

function createUnitOfWork(client: SqlClient, changes: ChangeTracker): UnitOfWork {
  return {
    invoices: new PostgresInvoiceRepository(client, changes),
    payments: new PostgresPaymentRepository(client, changes),
    receipts: new PostgresReceiptRepository(client, changes),
    lateFeeRates: new PostgresLateFeeRateRepository(client),
    outbox: new PostgresOutboxRepository(client, changes),
    processedEvents: new PostgresProcessedEventRepository(client),
  };
}

export class PostgresTransactionRunner implements TransactionRunner {
  constructor(private readonly pool: SqlPool) {}

  async run<T>(work: (unit: UnitOfWork) => Promise<T>): Promise<T> {
    const connection = await this.pool.connect();
    const changes = new ChangeTracker();
    let broken = false;
    try {
      await connection.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await work(createUnitOfWork(connection, changes));
      await changes.flush(connection);
      await connection.query('COMMIT');
      return result;
    } catch (error) {
      await connection.query('ROLLBACK').catch(() => {
        broken = true;
      });
      const { code } = error as { code?: unknown };
      throw typeof code === 'string' && RETRYABLE_SQL_STATES.has(code)
        ? new ConcurrencyConflictError()
        : error;
    } finally {
      connection.release(broken);
    }
  }
}
