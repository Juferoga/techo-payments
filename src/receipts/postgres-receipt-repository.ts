import type { ChangeTracker } from '../persistence/change-tracker';
import { placeholders, SqlClient } from '../persistence/sql-client';
import { Receipt } from './receipt';
import { nextReceiptNumber, receiptNumberPrefix } from './receipt-number';
import type { ReceiptRepository } from './receipt-repository';

const COLUMNS = 'id, payment_id, number, object_key, status, attempts, last_error, created_at, updated_at';

const toReceipt = (row: any) =>
  new Receipt({
    id: row.id,
    paymentId: row.payment_id,
    number: row.number,
    objectKey: row.object_key,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

export class PostgresReceiptRepository implements ReceiptRepository {
  constructor(
    private readonly client: SqlClient,
    private readonly changes: ChangeTracker,
  ) {}

  async allocateNumber(year: number): Promise<string> {
    await this.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `payments.receipt-number:${year}`,
    ]);
    const { rows } = await this.client.query(
      'SELECT max(number) AS last_number FROM receipts WHERE number LIKE $1',
      [`${receiptNumberPrefix(year)}%`],
    );
    return nextReceiptNumber(year, rows[0].last_number ?? undefined);
  }

  findByPaymentId(paymentId: string): Promise<Receipt | undefined> {
    return this.findOne('payment_id = $1', paymentId);
  }

  lockById(id: string): Promise<Receipt | undefined> {
    return this.findOne('id = $1 FOR UPDATE', id);
  }

  lockByPaymentId(paymentId: string): Promise<Receipt | undefined> {
    return this.findOne('payment_id = $1 FOR UPDATE', paymentId);
  }

  add(receipt: Receipt): void {
    this.changes.registerNew(receipt, async (client) => {
      await client.query(`INSERT INTO receipts (${COLUMNS}) VALUES (${placeholders(9)})`, [
        receipt.id,
        receipt.paymentId,
        receipt.number,
        receipt.objectKey,
        receipt.status,
        receipt.attempts,
        receipt.lastError ?? null,
        receipt.createdAt,
        receipt.updatedAt,
      ]);
    });
  }

  update(receipt: Receipt): void {
    this.changes.registerDirty(receipt, async (client) => {
      await client.query(
        'UPDATE receipts SET status = $1, attempts = $2, last_error = $3, updated_at = $4 WHERE id = $5',
        [receipt.status, receipt.attempts, receipt.lastError ?? null, receipt.updatedAt, receipt.id],
      );
    });
  }

  private async findOne(condition: string, value: string): Promise<Receipt | undefined> {
    const { rows } = await this.client.query(`SELECT ${COLUMNS} FROM receipts WHERE ${condition}`, [value]);
    return rows[0] && toReceipt(rows[0]);
  }
}
