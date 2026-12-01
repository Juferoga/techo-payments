import { describe, expect, it } from 'vitest';
import { PostgresTransactionRunner } from '../../src/persistence/postgres-transaction-runner';
import { createDatabasePool, parseSafeNumber } from '../../src/persistence/database';
import { types } from 'pg';
import type { SqlResult } from '../../src/persistence/sql-client';
import { createEvent } from '../../src/messaging/domain-event';
import { backgroundContext } from '../../src/context/request-context';
import { Receipt } from '../../src/receipts/receipt';
import { ConcurrencyConflictError } from '../../src/shared/errors';
import { anInvoice } from '../support/fixtures';

type Script = [RegExp, Partial<SqlResult> | Error][];

function fakeDatabase(script: Script = []) {
  const statements: { sql: string; values: unknown[] }[] = [];
  const releases: unknown[] = [];
  const runner = new PostgresTransactionRunner({
    connect: async () => ({
      query: async (text: string, values: unknown[] = []) => {
        const sql = text.replace(/\s+/g, ' ').trim();
        statements.push({ sql, values });
        const answer = script.find(([pattern]) => pattern.test(sql))?.[1];
        if (answer instanceof Error) {
          throw answer;
        }
        return { rows: [], rowCount: 1, ...answer };
      },
      release: (broken) => void releases.push(broken),
    }),
  });
  const verbs = () => statements.map(({ sql }) => sql.split(' ').slice(0, 3).join(' '));
  return { runner, statements, releases, verbs };
}

const invoiceRow = {
  id: 'i', lease_id: 'l', unit_id: 'u', tenant_user_id: 't', owner_user_id: 'o', period: '2026-12',
  issue_date: '2026-12-01', due_date: '2026-12-05', total_amount: 900_000, paid_amount: 0,
  status: 'PENDING', version: 4, created_at: new Date(0), updated_at: new Date(0),
};
const paymentRow = {
  id: 'p', invoice_id: 'i', amount: 10, method: 'SIMULATED_CASH', reference: 'r', idempotency_key: 'k',
  request_hash: 'h', response_body: { ok: true }, paid_at: new Date(0),
  tenant_user_id: 't', owner_user_id: 'o', period: '2026-12',
};

describe('unidad de trabajo sobre Postgres', () => {
  it('escribe al confirmar, en orden de registro y una vez por objeto', async () => {
    const database = fakeDatabase();
    const invoice = anInvoice();
    const receipt = Receipt.request('p', 'TECHO-2026-000001', new Date());

    await database.runner.run(async (unit) => {
      unit.invoices.update(invoice);
      unit.receipts.add(receipt);
      unit.invoices.update(invoice);
      unit.receipts.update(receipt);
      unit.outbox.add(createEvent('receipt.ready', {}, backgroundContext(), new Date()));
      receipt.status = 'READY';
      expect(database.statements).toHaveLength(1);
    });

    expect(database.verbs()).toEqual([
      'BEGIN ISOLATION LEVEL',
      'UPDATE invoices SET',
      'DELETE FROM invoice_items',
      'INSERT INTO receipts',
      'INSERT INTO outbox_events',
      'COMMIT',
    ]);
    expect(database.statements[3].values).toContain('READY');
    expect(invoice.version).toBe(1);
    expect(database.releases).toEqual([false]);
  });

  it('deshace todo si la versión de la cuenta ya cambió', async () => {
    const database = fakeDatabase([[/^UPDATE invoices/, { rowCount: 0 }]]);

    await expect(
      database.runner.run(async (unit) => {
        unit.invoices.update(anInvoice());
        unit.receipts.add(Receipt.request('p', 'TECHO-2026-000001', new Date()));
      }),
    ).rejects.toBeInstanceOf(ConcurrencyConflictError);

    expect(database.verbs()).toEqual(['BEGIN ISOLATION LEVEL', 'UPDATE invoices SET', 'ROLLBACK']);
  });

  it('trata una llave repetida como conflicto y descarta la conexión rota', async () => {
    const duplicate = Object.assign(new Error('duplicate'), { code: '23505' });
    const database = fakeDatabase([
      [/^INSERT INTO processed_events/, duplicate],
      [/^ROLLBACK/, new Error('sin conexión')],
    ]);

    await expect(database.runner.run((unit) => unit.processedEvents.claim('e', new Date()))).rejects.toBeInstanceOf(
      ConcurrencyConflictError,
    );
    expect(database.releases).toEqual([true]);
  });

  it('toma el bloqueo del año antes de leer el último consecutivo', async () => {
    const database = fakeDatabase([[/max\(number\)/, { rows: [{ last_number: 'TECHO-2026-000041' }] }]]);

    const number = await database.runner.run((unit) => unit.receipts.allocateNumber(2026));

    expect(number).toBe('TECHO-2026-000042');
    expect(database.statements[1]).toEqual({
      sql: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      values: ['payments.receipt-number:2026'],
    });
    expect(database.statements[2].values).toEqual(['TECHO-2026-%']);
  });

  it('inserta la cuenta y sus ítems solo si el contrato no tiene una en el periodo', async () => {
    const fresh = fakeDatabase();
    const repeated = fakeDatabase([[/^INSERT INTO invoices/, { rowCount: 0 }]]);

    expect(await fresh.runner.run((unit) => unit.invoices.insertIfAbsent(anInvoice()))).toBe(true);
    expect(await repeated.runner.run((unit) => unit.invoices.insertIfAbsent(anInvoice()))).toBe(false);

    expect(fresh.statements[1].sql).toContain('ON CONFLICT (lease_id, period) DO NOTHING');
    expect(fresh.verbs()).toContain('INSERT INTO invoice_items');
    expect(repeated.verbs()).not.toContain('INSERT INTO invoice_items');
  });

  it('filtra con parámetros y exige saldo en las cuentas por vencer', async () => {
    const database = fakeDatabase([
      [/^SELECT count/, { rows: [{ total: 7 }] }],
      [/^SELECT id, lease_id/, { rows: [invoiceRow] }],
    ]);

    const found = await database.runner.run((unit) =>
      unit.invoices.search(
        { tenantUserId: "t' OR 1=1", status: 'PENDING', dueWindow: { from: '2026-12-01', to: '2026-12-04' } },
        { page: 2, size: 5 },
      ),
    );

    expect(found).toMatchObject({ total: 7, items: [{ leaseId: 'l', pendingAmount: 900_000, version: 4 }] });
    expect(database.statements[1].sql).toContain(
      "WHERE tenant_user_id = $1 AND status = $2 AND due_date >= $3 AND due_date <= $4 AND status <> 'PAID' AND total_amount > paid_amount",
    );
    expect(database.statements[2].values).toEqual(["t' OR 1=1", 'PENDING', '2026-12-01', '2026-12-04', 5, 10]);
  });

  it('traduce filas de cuentas, pagos, recibos, tasas, saldos y outbox', async () => {
    const database = fakeDatabase([
      [/FROM invoices WHERE id = \$1/, { rows: [invoiceRow] }],
      [/FROM invoice_items WHERE/, { rows: [{ id: 'it', concept: 'RENT', description: 'Canon', amount: 900_000 }] }],
      [/^SELECT id FROM invoices/, { rows: [{ id: 'i' }] }],
      [/coalesce/, { rows: [{ pending: 5, overdue: 2, open_invoices: 1, next_due_date: null }] }],
      [/pg_try_advisory/, { rows: [{ locked: true }] }],
      [/^SELECT count/, { rows: [{ total: 1 }] }],
      [/FROM payments p/, { rows: [paymentRow] }],
      [/FROM receipts WHERE/, { rows: [{ id: 'r', payment_id: 'p', status: 'REQUESTED', last_error: null }] }],
      [/FROM late_fee_rates/, { rows: [{ valid_from: '2026-01-01', monthly_rate: 0.02 }] }],
      [/FROM outbox_events/, { rows: [{ event_id: 'e', event_type: 'receipt.ready', version: 1, occurred_at: new Date(0), payload: { a: 1 } }] }],
    ]);

    await database.runner.run(async (unit) => {
      expect(await unit.invoices.findById('i')).toMatchObject({ rentAmount: 900_000, dueDate: '2026-12-05' });
      expect(await unit.invoices.listOpenIds()).toEqual(['i']);
      expect(await unit.invoices.balanceOf('t', '2026-12-01')).toEqual({
        pendingAmount: 5, overdueAmount: 2, openInvoices: 1, nextDueDate: undefined,
      });
      expect(await unit.payments.tryLockIdempotencyKey('k')).toBe(true);
      expect(await unit.payments.findByIdempotencyKey('k')).toMatchObject({ responseBody: { ok: true } });
      expect(await unit.payments.findById('p')).toMatchObject({ tenantUserId: 't', payment: { invoiceId: 'i' } });
      expect(await unit.payments.listByInvoice('i')).toHaveLength(1);
      expect(await unit.payments.search({ invoiceId: 'i', tenantUserId: 't' }, { page: 0, size: 20 })).toMatchObject({ total: 1 });
      expect(await unit.receipts.findByPaymentId('p')).toMatchObject({ paymentId: 'p', lastError: undefined });
      await unit.receipts.lockById('r');
      await unit.receipts.lockByPaymentId('p');
      expect(await unit.lateFeeRates.list()).toEqual([{ validFrom: '2026-01-01', monthlyRate: 0.02 }]);
      expect(await unit.lateFeeRates.findEffective('2026-12-01')).toMatchObject({ monthlyRate: 0.02 });
      await unit.lateFeeRates.save({ validFrom: '2026-01-01', monthlyRate: 0.03 });
      expect(await unit.outbox.lockPending(10)).toEqual([
        expect.objectContaining({ eventId: 'e', source: 'payments', data: { a: 1 }, occurredAt: '1969-12-31T19:00:00.000-05:00' }),
      ]);
      await unit.outbox.markPublished('e', new Date());
      await unit.outbox.markFailed('e', 'x'.repeat(900));
      unit.payments.add({ ...(await unit.payments.findByIdempotencyKey('k'))! });
    });

    const sql = database.statements.map((statement) => statement.sql);
    expect(sql.filter((text) => text.endsWith('FOR UPDATE'))).toHaveLength(2);
    expect(sql.find((text) => text.includes('FROM outbox_events'))).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql.at(-2)).toContain('INSERT INTO payments');
    expect(database.statements.find((statement) => statement.sql.includes('last_error = $2'))!.values[1]).toHaveLength(500);
  });

  it('hace que el controlador entregue dinero y tasas como números y las fechas como texto', async () => {
    const settings = { host: 'postgres', port: 5432, name: 'techo', schema: 'payments', user: 'u', password: 'p' };

    await createDatabasePool(settings, () => {}).end();

    expect(types.getTypeParser(20)('900000')).toBe(900_000);
    expect(types.getTypeParser(1700)('0.0215')).toBe(0.0215);
    expect(types.getTypeParser(1082)('2026-12-05')).toBe('2026-12-05');
  });

  it('no acepta cantidades que pierdan precisión', () => {
    expect(parseSafeNumber('900000')).toBe(900_000);
    expect(() => parseSafeNumber('9007199254740993')).toThrow('rango seguro');
  });
});
