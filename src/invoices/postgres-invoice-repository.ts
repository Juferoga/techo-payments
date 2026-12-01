import type { ChangeTracker } from '../persistence/change-tracker';
import { placeholders, SqlClient } from '../persistence/sql-client';
import { ConcurrencyConflictError } from '../shared/errors';
import type { PageRequest, Slice } from '../shared/paging';
import { Invoice, InvoiceItem } from './invoice';
import type { Balance, InvoiceFilter, InvoiceRepository } from './invoice-repository';

const COLUMNS = `id, lease_id, unit_id, tenant_user_id, owner_user_id, period, issue_date, due_date,
  total_amount, paid_amount, status, version, created_at, updated_at`;

export const toInvoice = (row: any, items: InvoiceItem[] = []) =>
  new Invoice({
    id: row.id,
    leaseId: row.lease_id,
    unitId: row.unit_id,
    tenantUserId: row.tenant_user_id,
    ownerUserId: row.owner_user_id,
    period: row.period,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    totalAmount: row.total_amount,
    paidAmount: row.paid_amount,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
  });

function buildWhere(filter: InvoiceFilter): { where: string; values: unknown[] } {
  const conditions: string[] = [];
  const values: unknown[] = [];
  const add = (condition: (placeholder: string) => string, value: unknown) => {
    values.push(value);
    conditions.push(condition(`$${values.length}`));
  };
  const columns = {
    tenant_user_id: filter.tenantUserId,
    owner_user_id: filter.ownerUserId,
    lease_id: filter.leaseId,
    status: filter.status,
    period: filter.period,
  };
  for (const [column, value] of Object.entries(columns)) {
    if (value !== undefined) {
      add((placeholder) => `${column} = ${placeholder}`, value);
    }
  }
  if (filter.dueWindow) {
    add((placeholder) => `due_date >= ${placeholder}`, filter.dueWindow.from);
    add((placeholder) => `due_date <= ${placeholder}`, filter.dueWindow.to);
    conditions.push(`status <> 'PAID'`, 'total_amount > paid_amount');
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

export class PostgresInvoiceRepository implements InvoiceRepository {
  constructor(
    private readonly client: SqlClient,
    private readonly changes: ChangeTracker,
  ) {}

  async findById(id: string): Promise<Invoice | undefined> {
    const { rows } = await this.client.query(`SELECT ${COLUMNS} FROM invoices WHERE id = $1`, [id]);
    if (!rows[0]) {
      return undefined;
    }
    const items = await this.client.query(
      `SELECT id, concept, description, amount FROM invoice_items WHERE invoice_id = $1
       ORDER BY array_position(ARRAY['RENT', 'OTHER', 'LATE_INTEREST'], concept), id`,
      [id],
    );
    return toInvoice(rows[0], items.rows);
  }

  async search(filter: InvoiceFilter, page: PageRequest): Promise<Slice<Invoice>> {
    const { where, values } = buildWhere(filter);
    const count = await this.client.query(`SELECT count(*) AS total FROM invoices ${where}`, values);
    const { rows } = await this.client.query(
      `SELECT ${COLUMNS} FROM invoices ${where} ORDER BY due_date DESC, created_at DESC, id
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, page.size, page.page * page.size],
    );
    return { items: rows.map((row) => toInvoice(row)), total: count.rows[0].total };
  }

  async listOpenIds(): Promise<string[]> {
    const { rows } = await this.client.query(
      `SELECT id FROM invoices WHERE status <> 'PAID' ORDER BY due_date, id`,
    );
    return rows.map((row) => row.id);
  }

  async balanceOf(tenantUserId: string, today: string): Promise<Balance> {
    const { rows } = await this.client.query(
      `SELECT coalesce(sum(total_amount - paid_amount), 0) AS pending,
        coalesce(sum(total_amount - paid_amount) FILTER (WHERE status = 'OVERDUE'), 0) AS overdue,
        count(*) AS open_invoices,
        min(due_date) FILTER (WHERE status <> 'OVERDUE' AND due_date >= $2) AS next_due_date
       FROM invoices WHERE tenant_user_id = $1 AND status <> 'PAID'`,
      [tenantUserId, today],
    );
    const [row] = rows;
    return {
      pendingAmount: row.pending,
      overdueAmount: row.overdue,
      openInvoices: row.open_invoices,
      nextDueDate: row.next_due_date ?? undefined,
    };
  }

  async insertIfAbsent(invoice: Invoice): Promise<boolean> {
    const { rowCount } = await this.client.query(
      `INSERT INTO invoices (${COLUMNS}) VALUES (${placeholders(14)})
       ON CONFLICT (lease_id, period) DO NOTHING`,
      [
        invoice.id,
        invoice.leaseId,
        invoice.unitId,
        invoice.tenantUserId,
        invoice.ownerUserId,
        invoice.period,
        invoice.issueDate,
        invoice.dueDate,
        invoice.totalAmount,
        invoice.paidAmount,
        invoice.status,
        invoice.version,
        invoice.createdAt,
        invoice.updatedAt,
      ],
    );
    if (rowCount !== 1) {
      return false;
    }
    await this.saveItems(this.client, invoice.id, invoice.items);
    return true;
  }

  update(invoice: Invoice): void {
    this.changes.registerDirty(invoice, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE invoices SET total_amount = $1, paid_amount = $2, status = $3, updated_at = $4,
         version = version + 1 WHERE id = $5 AND version = $6`,
        [
          invoice.totalAmount,
          invoice.paidAmount,
          invoice.status,
          invoice.updatedAt,
          invoice.id,
          invoice.version,
        ],
      );
      if (rowCount !== 1) {
        throw new ConcurrencyConflictError();
      }
      invoice.version += 1;
      const lateItems = invoice.items.filter((item) => item.concept === 'LATE_INTEREST');
      await client.query(
        `DELETE FROM invoice_items WHERE invoice_id = $1 AND concept = 'LATE_INTEREST'
         AND NOT (id = ANY($2::uuid[]))`,
        [invoice.id, lateItems.map((item) => item.id)],
      );
      await this.saveItems(client, invoice.id, lateItems);
    });
  }

  private async saveItems(client: SqlClient, invoiceId: string, items: InvoiceItem[]): Promise<void> {
    for (const item of items) {
      await client.query(
        `INSERT INTO invoice_items (id, invoice_id, concept, description, amount) VALUES (${placeholders(5)})
         ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, amount = EXCLUDED.amount`,
        [item.id, invoiceId, item.concept, item.description, item.amount],
      );
    }
  }
}
