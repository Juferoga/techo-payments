import type { ChangeTracker } from '../persistence/change-tracker';
import { placeholders, SqlClient } from '../persistence/sql-client';
import type { PageRequest, Slice } from '../shared/paging';
import type { Payment } from './payment';
import type { PaymentFilter, PaymentRepository, PaymentWithParties } from './payment-repository';

const COLUMNS = `p.id, p.invoice_id, p.amount, p.method, p.reference, p.idempotency_key, p.request_hash,
  p.response_body, p.paid_at`;

const toPayment = (row: any): Payment => ({
  id: row.id,
  invoiceId: row.invoice_id,
  amount: row.amount,
  method: row.method,
  reference: row.reference,
  idempotencyKey: row.idempotency_key,
  requestHash: row.request_hash,
  responseBody: row.response_body,
  paidAt: row.paid_at,
});

export class PostgresPaymentRepository implements PaymentRepository {
  constructor(
    private readonly client: SqlClient,
    private readonly changes: ChangeTracker,
  ) {}

  async tryLockIdempotencyKey(key: string): Promise<boolean> {
    const { rows } = await this.client.query(
      'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
      [`payments.idempotency:${key}`],
    );
    return rows[0].locked === true;
  }

  async findByIdempotencyKey(key: string): Promise<Payment | undefined> {
    const { rows } = await this.client.query(
      `SELECT ${COLUMNS} FROM payments p WHERE p.idempotency_key = $1`,
      [key],
    );
    return rows[0] && toPayment(rows[0]);
  }

  async findById(id: string): Promise<PaymentWithParties | undefined> {
    const { rows } = await this.client.query(
      `SELECT ${COLUMNS}, i.tenant_user_id, i.owner_user_id, i.period
       FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.id = $1`,
      [id],
    );
    const [row] = rows;
    return (
      row && {
        payment: toPayment(row),
        tenantUserId: row.tenant_user_id,
        ownerUserId: row.owner_user_id,
        period: row.period,
      }
    );
  }

  async listByInvoice(invoiceId: string): Promise<Payment[]> {
    const { rows } = await this.client.query(
      `SELECT ${COLUMNS} FROM payments p WHERE p.invoice_id = $1 ORDER BY p.paid_at, p.id`,
      [invoiceId],
    );
    return rows.map(toPayment);
  }

  async search(filter: PaymentFilter, page: PageRequest): Promise<Slice<Payment>> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (filter.invoiceId) {
      values.push(filter.invoiceId);
      conditions.push(`p.invoice_id = $${values.length}`);
    }
    if (filter.tenantUserId) {
      values.push(filter.tenantUserId);
      conditions.push(`i.tenant_user_id = $${values.length}`);
    }
    const from = `FROM payments p JOIN invoices i ON i.id = p.invoice_id${
      conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
    }`;
    const count = await this.client.query(`SELECT count(*) AS total ${from}`, values);
    const { rows } = await this.client.query(
      `SELECT ${COLUMNS} ${from} ORDER BY p.paid_at DESC, p.id
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, page.size, page.page * page.size],
    );
    return { items: rows.map(toPayment), total: count.rows[0].total };
  }

  add(payment: Payment): void {
    this.changes.registerNew(payment, async (client) => {
      await client.query(
        `INSERT INTO payments (id, invoice_id, amount, method, reference, idempotency_key, request_hash,
         response_body, paid_at, created_at) VALUES (${placeholders(10)})`,
        [
          payment.id,
          payment.invoiceId,
          payment.amount,
          payment.method,
          payment.reference,
          payment.idempotencyKey,
          payment.requestHash,
          JSON.stringify(payment.responseBody),
          payment.paidAt,
          payment.paidAt,
        ],
      );
    });
  }
}
