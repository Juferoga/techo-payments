import type { SqlClient } from '../persistence/sql-client';
import type { LateFeeRate } from './late-fee-rate';
import type { LateFeeRateRepository } from './late-fee-rate-repository';

const toRate = (row: any): LateFeeRate => ({ validFrom: row.valid_from, monthlyRate: row.monthly_rate });

export class PostgresLateFeeRateRepository implements LateFeeRateRepository {
  constructor(private readonly client: SqlClient) {}

  async list(): Promise<LateFeeRate[]> {
    const { rows } = await this.client.query(
      'SELECT valid_from, monthly_rate FROM late_fee_rates ORDER BY valid_from',
    );
    return rows.map(toRate);
  }

  async findEffective(date: string): Promise<LateFeeRate | undefined> {
    const { rows } = await this.client.query(
      `SELECT valid_from, monthly_rate FROM late_fee_rates WHERE valid_from <= $1
       ORDER BY valid_from DESC LIMIT 1`,
      [date],
    );
    return rows[0] && toRate(rows[0]);
  }

  async save(rate: LateFeeRate): Promise<void> {
    await this.client.query(
      `INSERT INTO late_fee_rates (valid_from, monthly_rate) VALUES ($1, $2)
       ON CONFLICT (valid_from) DO UPDATE SET monthly_rate = EXCLUDED.monthly_rate`,
      [rate.validFrom, rate.monthlyRate],
    );
  }
}
